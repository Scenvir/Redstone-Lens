import net.minecraft.core.*;
import net.minecraft.world.Container;
import net.minecraft.world.item.*;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.server.level.*;
import net.minecraft.world.level.block.*;
import java.io.*;
class Experiment implements AutoCloseable {
  final ServerLevel w;
  int age=-1, warm=0;
  final PrintWriter out;
  Experiment(ServerLevel w,String[] args)throws IOException{
    this.w=w;out=new PrintWriter("flow.tsv");
    w.setChunkForced(0,0,true);
  }
  BlockPos pos(int k){return new BlockPos(2,80+k*6,6);}
  void beforeTick(){
    if(age>=0)return;
    if(++warm>2000)throw new IllegalStateException();
    if(warm<15||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    age=0;
    try(var r=new PrintWriter("push.tsv")){
      var registry=net.minecraft.core.registries.BuiltInRegistries.BLOCK;
      for(var b:registry){
        var st=b.defaultBlockState();
        r.println(registry.getKey(b)+" "+st.getPistonPushReaction()+" "+net.minecraft.world.level.block.piston.PistonBaseBlock.isPushable(st,w,pos(0),Direction.EAST,false,Direction.EAST)+" "+st.hasBlockEntity()+" "+st.isSolid());
      }
    }catch(Exception e){throw new RuntimeException(e);}
    for(int k=0;k<14;k++){
      var p=pos(k);
      for(int x=-1;x<=10;x++){
        var q=p.east(x);
        for(int y=-2;y<=0;y++){
          var a=q.above(y);
          set(a.north(),Blocks.STONE);set(a.south(),Blocks.STONE);
          boolean hole=(k==2&&x==3)||(k==7&&(x==0||x==7))||
              (k==8&&(x==1||x==7))||(k==9&&x>=3&&x<=8);
          if(x==-1||x==10||y==-2||(y==-1&&!hole))set(a,Blocks.STONE);
        }
      }
      if(k==3||k==5||k==6){
        var b=p.east(3).north();
        w.setBlockAndUpdate(b,Blocks.PISTON.defaultBlockState().setValue(net.minecraft.world.level.block.piston.PistonBaseBlock.FACING,Direction.SOUTH));
        if(k==5)set(p.east(3),Blocks.WATER);
        if(k==6)set(p.east(3),Blocks.STONE);
      }
      if(k<5||k>=9)set(p,Blocks.WATER);
      if(k==7||k==8)set(p.east(4),Blocks.WATER);
      if(k==10||k==11)set(p.east(),Blocks.RAIL);
      if(k==10)set(p.east(2),Blocks.WATER);
      if(k==1)set(p.east(2),Blocks.WATER);
      if(k==4||k>=12){
        var d=p.east(k==12?3:0).above();
        w.setBlockAndUpdate(d,Blocks.DISPENSER.defaultBlockState().setValue(DispenserBlock.FACING,Direction.DOWN));
        ((Container)w.getBlockEntity(d)).setItem(0,new ItemStack(k==4?Items.BUCKET:Items.WATER_BUCKET));
      }
    }
  }
  void set(BlockPos p,Block b){w.setBlockAndUpdate(p,b.defaultBlockState());}
  String show(BlockPos p){
    var b=w.getBlockState(p);
    if(b.is(Blocks.RAIL))return b.getFluidState().isEmpty()?"r":"R";
    if(b.isAir())return ".";
    if(b.is(Blocks.WATER))return Integer.toHexString(b.getValue(LiquidBlock.LEVEL));
    return b.is(Blocks.MOVING_PISTON)?"M":b.is(Blocks.PISTON_HEAD)?"H":"X";
  }
  String[] prev=new String[14];
  boolean step(){
    if(age<0)return false;
    ++age;
    for(int k=0;k<14;k++){
      var p=pos(k);
      if(k==4&&age==28)set(p.above(2),Blocks.REDSTONE_BLOCK);
      if(k>=12){
        var power=p.east(k==12?3:0).above(2);
        if(age==22||age==42)set(power,Blocks.REDSTONE_BLOCK);
        if(age==32)set(power,Blocks.AIR);
      }
      String state="";
      for(int x=0;x<10;x++)state+=show(p.east(x));
      if(k==2)state+=show(p.east(3).below());
      if(k>=7&&k<=9)for(int x=0;x<10;x++)state+=show(p.east(x).below());
      if(k==4||k>=12){
        var item=((Container)w.getBlockEntity(p.east(k==12?3:0).above())).getItem(0);
        state+=item.is(Items.BUCKET)?"b":item.is(Items.WATER_BUCKET)?"W":"-";
      }
      if(!state.equals(prev[k])){out.println(k+" "+age+" "+state);prev[k]=state;}
      if(k==3||k==5||k==6){
        if(age==(k==3?22:1))set(p.east(3).north(2),Blocks.REDSTONE_BLOCK);
        if(age==42)set(p.east(3).north(2),Blocks.AIR);
      }
    }
    return age>=105;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){out.close();System.out.println("MEASURED "+age);}
}
